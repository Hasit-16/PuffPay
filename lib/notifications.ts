import { createClient } from "@supabase/supabase-js";
import webpush from "web-push";

interface PushSubscriptionRow {
    id: string;
    endpoint: string;
    p256dh: string;
    auth: string;
}

function getErrorStatusCode(err: unknown): number | undefined {
    if (typeof err === "object" && err !== null && "statusCode" in err) {
        const statusCode = (err as { statusCode: unknown }).statusCode;
        if (typeof statusCode === "number") {
            return statusCode;
        }
    }
    return undefined;
}

export async function sendPushNotification(
    targetUserId: string,
    title: string,
    body: string,
    data?: Record<string, unknown>
): Promise<{ success: boolean; count?: number; error?: string }> {
    const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
    const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY;

    if (!vapidPublicKey || !vapidPrivateKey) {
        console.warn("VAPID keys are missing; skipping push notification.");
        return { success: false, error: "VAPID not configured" };
    }

    try {
        webpush.setVapidDetails(
            process.env.VAPID_SUBJECT || "mailto:admin@puffpay.com",
            vapidPublicKey,
            vapidPrivateKey
        );

        const supabase = createClient(
            process.env.NEXT_PUBLIC_SUPABASE_URL!,
            process.env.SUPABASE_SERVICE_ROLE_KEY!
        );

        const { data: subscriptions, error } = await supabase
            .from("push_subscriptions")
            .select("id, endpoint, p256dh, auth")
            .eq("user_id", targetUserId);

        if (error) {
            console.error("DB Error fetching subscriptions:", error);
            return { success: false, error: "Failed to fetch subscriptions" };
        }

        const typedSubscriptions = (subscriptions ?? []) as PushSubscriptionRow[];

        if (typedSubscriptions.length === 0) {
            return { success: true, count: 0 };
        }

        const payload = JSON.stringify({
            title,
            body,
            data: data ?? {},
        });

        const pushOptions: webpush.RequestOptions = {
            TTL: 86400,
            headers: {
                Urgency: "high",
            },
        };

        const pushPromises = typedSubscriptions.map(async (sub) => {
            try {
                const pushSubscription: webpush.PushSubscription = {
                    endpoint: sub.endpoint,
                    keys: {
                        p256dh: sub.p256dh,
                        auth: sub.auth,
                    },
                };

                await webpush.sendNotification(pushSubscription, payload, pushOptions);
            } catch (err: unknown) {
                const statusCode = getErrorStatusCode(err);
                if (statusCode === 404 || statusCode === 410) {
                    await supabase.from("push_subscriptions").delete().eq("id", sub.id);
                } else {
                    console.error("Error sending push to subscription:", err);
                }
            }
        });

        await Promise.allSettled(pushPromises);

        return { success: true, count: typedSubscriptions.length };
    } catch (error: unknown) {
        console.error("Error in sendPushNotification:", error);
        const message = error instanceof Error ? error.message : "Internal Server Error";
        return { success: false, error: message };
    }
}
