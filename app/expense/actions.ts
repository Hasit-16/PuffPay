"use server";

import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import { sendPushNotification } from "@/lib/notifications";

interface TransactionInsertRow {
    payer_id: string;
    borrower_id: string;
    amount: number;
    description: string;
    status: "pending";
}

export async function createTransaction(formData: FormData) {
    const supabase = await createClient();
    const {
        data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
        throw new Error("Unauthorized");
    }

    const amount = Number(formData.get("amount"));
    const description = formData.get("description") as string;
    let borrowerIds: string[] = [];

    // Check for multiple borrowers (Group Mode)
    const borrowerIdsJson = formData.get("borrower_ids") as string;
    if (borrowerIdsJson) {
        try {
            borrowerIds = JSON.parse(borrowerIdsJson);
        } catch (e) {
            console.error("Error parsing borrower_ids:", e);
            return { error: "Invalid borrower data" };
        }
    }

    // Fallback or Individual Mode logic (if frontend sends borrower_id)
    const singleBorrowerId = formData.get("borrower_id") as string;
    if (borrowerIds.length === 0 && singleBorrowerId) {
        borrowerIds = [singleBorrowerId];
    }

    // Validation
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1000000) {
        return { error: "Amount must be a finite number between 0 and 1,000,000" };
    }

    if (borrowerIds.length === 0) {
        return { error: "Please select at least one friend to split with" };
    }

    if (!description) {
        return { error: "Description is required" };
    }

    // Calculate Split
    // Total Amount = X
    // Split among N people (borrowers)
    // Wait, if I am paying 300 for 3 people (Me + A + B).
    // The "borrowers" list usually excludes ME if I am paying. 
    // In my UI logic:
    // Individual Mode: I select Friend A. I pay 100. Friend A owes me 100? Or split 50/50?
    // Current logic: "Assuming 100% split: You met the expense, they owe you." -> The input amount is what THEY owe.
    // BUT for Group Mode: "Splitting ₹300 between 2 people (₹150 each)" -> Input is TOTAL.

    // ADJUSTMENT:
    // If mode is 'individual', existing behavior was: Input Amount = Debt Amount.
    // If mode is 'group', Input Amount = Total Bill.
    // We need to know the mode or infer it?
    // The UI sends `mode` in formData.

    const mode = formData.get("mode") as string; // 'individual' | 'group'

    const rows: TransactionInsertRow[] = [];

    if (mode === 'group') {
        const splitType = formData.get("split_type") as string; // 'equal' | 'exact'

        // Group Split Logic
        const splitCount = borrowerIds.length;
        if (splitCount === 0) return { error: "No one to split with" };

        // Filter out myself from borrowers (I don't pay myself)
        const others = borrowerIds.filter(id => id !== user.id);

        if (others.length === 0 && borrowerIds.includes(user.id)) {
            return { error: "You cannot split an expense only with yourself" };
        }

        if (splitType === 'exact') {
            const exactAmountsJson = formData.get("exact_amounts") as string;
            let exactAmounts: Record<string, number> = {};
            try {
                const parsed: unknown = JSON.parse(exactAmountsJson);
                if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
                    return { error: "Invalid exact amounts data" };
                }
                exactAmounts = parsed as Record<string, number>;
            } catch {
                return { error: "Invalid exact amounts data" };
            }

            for (const borrowerId of borrowerIds) {
                const val = exactAmounts[borrowerId];
                if (typeof val !== "number" || !Number.isFinite(val) || val < 0) {
                    return { error: "Invalid exact amount for a member" };
                }
            }

            const totalExact = borrowerIds.reduce((sum, id) => sum + exactAmounts[id], 0);
            if (Math.abs(totalExact - amount) > 0.01) {
                return { error: "Amounts do not match total" };
            }

            for (const borrowerId of others) {
                const debtAmount = Math.round(exactAmounts[borrowerId] * 100) / 100;
                if (debtAmount > 0) {
                    rows.push({
                        payer_id: user.id,
                        borrower_id: borrowerId,
                        amount: debtAmount,
                        description,
                        status: "pending",
                    });
                }
            }
        } else {
            // EQUAL SPLIT
            const splitAmount = Math.round((amount / splitCount) * 100) / 100;
            if (splitAmount <= 0) {
                return { error: "Split amount must be greater than 0" };
            }

            for (const borrowerId of others) {
                rows.push({
                    payer_id: user.id,
                    borrower_id: borrowerId,
                    amount: splitAmount,
                    description,
                    status: "pending",
                });
            }
        }
    } else {
        // Individual Mode
        const otherBorrowers = borrowerIds.filter(id => id !== user.id);
        if (otherBorrowers.length === 0) {
            return { error: "You cannot add an expense to yourself" };
        }

        const roundedAmount = Math.round(amount * 100) / 100;
        if (roundedAmount <= 0) {
            return { error: "Amount must be greater than 0" };
        }

        for (const borrowerId of otherBorrowers) {
            rows.push({
                payer_id: user.id,
                borrower_id: borrowerId,
                amount: roundedAmount,
                description,
                status: "pending",
            });
        }
    }

    if (rows.length === 0) {
        return { error: "No valid transactions to create" };
    }

    const { error: insertError } = await supabase.from("transactions").insert(rows);
    if (insertError) {
        console.error("Error inserting transactions:", insertError);
        return { error: "Failed to create transactions" };
    }

    try {
        const usersToNotify = rows.map(row => row.borrower_id);
        await Promise.allSettled(
            usersToNotify.map(id =>
                sendPushNotification(
                    id,
                    "💸 New PuffPay Expense",
                    `You were added to a new bill: ${description}`
                )
            )
        );
    } catch (notifError) {
        console.error("Failed to send push notification:", notifError);
        // We catch the error so a failed notification doesn't crash the actual expense creation!
    }
    revalidatePath("/dashboard");
    revalidatePath("/activity");
    return { success: true };
}
