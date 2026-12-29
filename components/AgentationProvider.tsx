"use client";

import { useSyncExternalStore } from "react";
import { Agentation } from "agentation";

const emptySubscribe = () => () => {};

export default function AgentationProvider() {
    const mounted = useSyncExternalStore(
        emptySubscribe,
        () => true,
        () => false
    );

    if (!mounted || process.env.NODE_ENV !== "development") {
        return null;
    }

    return <Agentation />;
}
