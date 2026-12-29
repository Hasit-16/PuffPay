"use client";

import { useSyncExternalStore } from "react";

const GREETINGS = [
    "Welcome back,",
    "Good to see you,",
    "Hello,",
    "Greetings,",
    "Ready to settle up,",
    "Nice to see you,"
];

const emptySubscribe = () => () => {};
const clientGreeting = GREETINGS[Math.floor(Math.random() * GREETINGS.length)];

export default function DashboardGreeting({ username }: { username: string }) {
    const greeting = useSyncExternalStore(
        emptySubscribe,
        () => clientGreeting,
        () => "Welcome back,"
    );

    return (
        <div className="flex flex-col mb-6">
            <span className="text-xl text-zinc-400 font-medium tracking-wide">
                {greeting}
            </span>
            <span className="text-3xl font-extrabold text-zinc-50 mt-1">
                {username}!
            </span>
        </div>
    );
}
