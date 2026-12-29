"use client";

import { useState, useSyncExternalStore } from "react";
import Link from "next/link";

const emptySubscribe = () => () => {};

function getShouldShowBanner() {
    const bannerDismissed = localStorage.getItem("pushBannerDismissed");
    const isPushEnabled =
        "Notification" in window &&
        Notification.permission === "granted";

    return !bannerDismissed && !isPushEnabled;
}

export default function NotificationBanner() {
    const [dismissed, setDismissed] = useState(false);
    const shouldShow = useSyncExternalStore(
        emptySubscribe,
        getShouldShowBanner,
        () => false
    );

    const handleDismiss = () => {
        setDismissed(true);
        localStorage.setItem("pushBannerDismissed", "true");
    };

    if (dismissed || !shouldShow) return null;

    return (
        <div className="bg-blue-600/10 border border-blue-500/20 text-blue-100 px-4 py-3 rounded-xl shadow-lg flex justify-between items-center mb-6">
            <div className="flex items-center gap-3">
                <span className="text-xl">🔔</span>
                <p className="text-sm font-medium">
                    Never miss a payment! Push notifications are now live.{" "}
                    <Link href="/profile" className="underline font-bold text-blue-400 hover:text-blue-300">
                        Enable them here
                    </Link>.
                </p>
            </div>
            <button
                onClick={handleDismiss}
                className="text-gray-400 hover:text-white transition-colors p-2"
                aria-label="Dismiss"
            >
                ✕
            </button>
        </div>
    );
}