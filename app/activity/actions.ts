"use server";

import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";

export interface ActivityItem {
    id: string;
    amount: number;
    description: string;
    created_at: string;
    status: 'pending' | 'paid' | 'confirming' | 'settled' | 'rejected';
    type: "paid" | "borrowed"; // paid = money out, borrowed = money in
    otherPerson: {
        id: string;
        username: string | null;
        avatar_url: string | null;
    };
}

export interface GroupedActivity {
    [date: string]: ActivityItem[];
}

interface ProfileSummary {
    id: string;
    username: string | null;
    avatar_url: string | null;
}

interface TransactionWithProfiles {
    id: string;
    amount: number | string;
    description: string | null;
    status: ActivityItem["status"];
    created_at: string;
    payer_id: string | null;
    borrower_id: string | null;
    payer: ProfileSummary | ProfileSummary[] | null;
    borrower: ProfileSummary | ProfileSummary[] | null;
}

function extractProfile(profile: ProfileSummary | ProfileSummary[] | null): ProfileSummary | null {
    if (!profile) return null;
    return Array.isArray(profile) ? (profile[0] ?? null) : profile;
}

export async function getActivityLog(): Promise<GroupedActivity> {
    const supabase = await createClient();
    const {
        data: { user },
    } = await supabase.auth.getUser();

    if (!user) return {};

    // Fetch transactions where user is involved
    const { data: transactions, error } = await supabase
        .from("transactions")
        .select(`
            id,
            amount,
            description,
            status,
            created_at,
            payer_id,
            borrower_id,
            payer:profiles!transactions_payer_id_fkey(id, username, avatar_url),
            borrower:profiles!transactions_borrower_id_fkey(id, username, avatar_url)
        `)
        .or(`payer_id.eq.${user.id},borrower_id.eq.${user.id}`)
        .order("created_at", { ascending: false });

    if (error) {
        console.error("Error fetching activity:", error);
        return {};
    }

    const grouped: GroupedActivity = {};

    // Process and group
    (transactions as TransactionWithProfiles[]).forEach((t) => {
        const isPayer = t.payer_id === user.id;

        // If I am Payer: I paid money. Money Out.
        // If I am Borrower: I received value/money. Money In.
        const type = isPayer ? "paid" : "borrowed";

        // The "Other Person" is the one who is NOT me.
        // If I am Payer, other is Borrower.
        // If I am Borrower, other is Payer.
        const otherPerson = extractProfile(isPayer ? t.borrower : t.payer);

        if (!otherPerson) return; // Should not happen if data integrity is good

        const dateObj = new Date(t.created_at);
        const dateKey = getDateLabel(dateObj);

        if (!grouped[dateKey]) {
            grouped[dateKey] = [];
        }

        grouped[dateKey].push({
            id: t.id,
            amount: Number(t.amount),
            description: t.description || "Expense",
            created_at: t.created_at,
            status: t.status,
            type,
            otherPerson: {
                id: otherPerson.id,
                username: otherPerson.username,
                avatar_url: otherPerson.avatar_url,
            },
        });
    });

    return grouped;
}

function getDateLabel(date: Date): string {
    const today = new Date();
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);

    if (isSameDay(date, today)) return "Today";
    if (isSameDay(date, yesterday)) return "Yesterday";

    return date.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: date.getFullYear() !== today.getFullYear() ? "numeric" : undefined,
    });
}

function isSameDay(d1: Date, d2: Date) {
    return (
        d1.getFullYear() === d2.getFullYear() &&
        d1.getMonth() === d2.getMonth() &&
        d1.getDate() === d2.getDate()
    );
}

export async function deleteTransaction(transactionId: string) {
    const supabase = await createClient();
    const {
        data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
        throw new Error("Unauthorized");
    }

    // Verify ownership (payer only) and status
    const { data: transaction, error: fetchError } = await supabase
        .from("transactions")
        .select("payer_id, status")
        .eq("id", transactionId)
        .single();

    if (fetchError || !transaction) {
        throw new Error("Transaction not found");
    }

    if (transaction.payer_id !== user.id) {
        throw new Error("Only the payer can delete this transaction");
    }

    if (transaction.status === 'settled') {
        throw new Error("Cannot delete a settled transaction");
    }

    const { error } = await supabase.from("transactions").delete().eq("id", transactionId);

    if (error) {
        console.error("Error deleting transaction (DB):", error);
        throw new Error("Failed to delete transaction: " + error.message);
    }

    revalidatePath("/activity");
    revalidatePath("/dashboard");
    return { success: true };
}

export async function updateTransaction(transactionId: string, amount: number, description: string) {
    const supabase = await createClient();
    const {
        data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
        throw new Error("Unauthorized");
    }

    // Verify ownership
    const { data: transaction, error: fetchError } = await supabase
        .from("transactions")
        .select("payer_id, borrower_id")
        .eq("id", transactionId)
        .single();

    if (fetchError || !transaction) {
        throw new Error("Transaction not found");
    }

    if (transaction.payer_id !== user.id && transaction.borrower_id !== user.id) {
        throw new Error("You do not have permission to edit this transaction");
    }

    const { error } = await supabase
        .from("transactions")
        .update({ amount, description })
        .eq("id", transactionId);

    if (error) {
        console.error("Error updating transaction:", error);
        throw new Error("Failed to update transaction");
    }

    revalidatePath("/activity");
    revalidatePath("/dashboard");
    return { success: true };
}
