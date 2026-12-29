import { timingSafeEqual } from "crypto";
import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { sendPushNotification } from "@/lib/notifications";

interface SendNotificationBody {
    targetUserId?: unknown;
    title?: unknown;
    body?: unknown;
    data?: unknown;
}

function isValidInternalSecret(provided: string | null, expected: string | undefined): boolean {
    if (!expected || !provided) return false;
    const providedBuf = Buffer.from(provided);
    const expectedBuf = Buffer.from(expected);
    if (providedBuf.length !== expectedBuf.length) return false;
    return timingSafeEqual(providedBuf, expectedBuf);
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function POST(req: Request) {
    try {
        const internalSecret = process.env.INTERNAL_API_SECRET;
        const providedSecret = req.headers.get("x-internal-secret");
        const hasValidSecret = isValidInternalSecret(providedSecret, internalSecret);

        if (!hasValidSecret) {
            const supabase = await createClient();
            const {
                data: { user },
            } = await supabase.auth.getUser();

            if (!user) {
                return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
            }
        }

        const rawBody = (await req.json()) as SendNotificationBody;
        const { targetUserId, title, body, data } = rawBody;

        if (
            typeof targetUserId !== "string" ||
            targetUserId.length === 0 ||
            typeof title !== "string" ||
            title.length === 0
        ) {
            return NextResponse.json({ error: "Missing target userId or title" }, { status: 400 });
        }

        const result = await sendPushNotification(
            targetUserId,
            title,
            typeof body === "string" ? body : "",
            isRecord(data) ? data : undefined
        );

        if (!result.success) {
            return NextResponse.json(
                { error: result.error || "Failed to send notification" },
                { status: 500 }
            );
        }

        return NextResponse.json(result);
    } catch (error: unknown) {
        console.error("Error in POST /api/notifications/send:", error);
        return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
    }
}