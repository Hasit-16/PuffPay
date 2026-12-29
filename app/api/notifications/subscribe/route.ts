import { NextResponse } from "next/server";
import { createClient as createServiceClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import webpush from "web-push";

interface SubscribeRequestBody {
    subscription?: {
        endpoint?: unknown;
        keys?: {
            p256dh?: unknown;
            auth?: unknown;
        };
    };
}

export async function POST(req: Request) {
    try {
        const supabaseAuth = await createClient();
        const {
            data: { user },
        } = await supabaseAuth.auth.getUser();

        if (!user) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        const userId = user.id;
        const body = (await req.json()) as SubscribeRequestBody;
        const subscription = body?.subscription;

        const endpoint = subscription?.endpoint;
        const p256dh = subscription?.keys?.p256dh;
        const auth = subscription?.keys?.auth;

        if (
            typeof endpoint !== "string" ||
            endpoint.length === 0 ||
            typeof p256dh !== "string" ||
            p256dh.length === 0 ||
            typeof auth !== "string" ||
            auth.length === 0
        ) {
            return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
        }

        const supabase = createServiceClient(
            process.env.NEXT_PUBLIC_SUPABASE_URL!,
            process.env.SUPABASE_SERVICE_ROLE_KEY!
        );

        // Upsert subscription
        const { error } = await supabase
            .from("push_subscriptions")
            .upsert(
                {
                    user_id: userId,
                    endpoint: endpoint,
                    p256dh: p256dh,
                    auth: auth,
                },
                { onConflict: "user_id, endpoint" }
            );

        if (error) {
            console.error("====== DATABASE ERROR SAVING SUBSCRIPTION ======");
            console.error(JSON.stringify(error, null, 2));
            console.error("==========================================");
            return NextResponse.json({ error: "Failed to save subscription", details: error }, { status: 500 });
        }

        // ==========================================
        // 🔔 2. INSTANT "WELCOME" NOTIFICATION 🔔
        // ==========================================
        try {
            const vapidPublicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
            const vapidPrivateKey = process.env.VAPID_PRIVATE_KEY;

            if (vapidPublicKey && vapidPrivateKey) {
                webpush.setVapidDetails(
                    process.env.VAPID_SUBJECT || "mailto:admin@puffpay.com",
                    vapidPublicKey,
                    vapidPrivateKey
                );

                const payload = JSON.stringify({
                    title: "🔔 Notifications Enabled!",
                    body: "You're all set! We'll notify you about new expenses and settlements.",
                });

                const pushSubscription: webpush.PushSubscription = {
                    endpoint,
                    keys: {
                        p256dh,
                        auth,
                    },
                };

                await webpush.sendNotification(pushSubscription, payload);
            }
        } catch (pushError: unknown) {
            console.error("====== ERROR SENDING WELCOME PUSH ======");
            console.error(pushError);
            console.error("==========================================");
            // Note: We catch the error but don't return a 500 status here,
            // because the database save was still successful!
        }
        // ==========================================

        return NextResponse.json({ success: true });
    } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        console.error("====== CATCH BLOCK ERROR IN SUBSCRIBE ROUTE ======");
        console.error(message);
        console.error("================================================");
        return NextResponse.json({ error: "Internal Server Error", details: message }, { status: 500 });
    }
}