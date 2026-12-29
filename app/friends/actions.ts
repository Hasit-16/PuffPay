"use server";

import { createClient } from "@/lib/supabase/server";
import { revalidatePath } from "next/cache";
import { sendPushNotification } from "@/lib/notifications";

async function notifyUserSafely(targetUserId: string, title: string, body: string) {
    try {
        await Promise.allSettled([sendPushNotification(targetUserId, title, body)]);
    } catch (error) {
        console.error("Failed to send push notification:", error);
    }
}

interface FriendProfileRow {
    id: string;
    username: string | null;
    avatar_url: string | null;
}

interface FriendshipWithFriendRow {
    id: string;
    user_id: string;
    friend_id: string;
    is_favorite: boolean | null;
    created_at: string;
    friend: FriendProfileRow | FriendProfileRow[] | null;
}

function escapePostgrestQuery(input: string): string {
    return input
        .replace(/[,()]/g, "")
        .replace(/[\\%_]/g, (char) => `\\${char}`);
}

export interface UserResult {
    id: string;
    username: string | null;
    avatar_url: string | null;
    friendship_status?: "none" | "pending" | "accepted" | "sent";
}

export async function searchUsers(query: string): Promise<UserResult[]> {
    if (!query || query.length < 3) return [];

    const supabase = await createClient();
    const {
        data: { user },
    } = await supabase.auth.getUser();

    if (!user) return [];

    const sanitizedQuery = escapePostgrestQuery(query.trim());
    if (sanitizedQuery.length === 0) return [];

    // 1. Search profiles
    const { data: profiles, error } = await supabase
        .from("profiles")
        .select("id, username, avatar_url")
        .or(`username.ilike.%${sanitizedQuery}%,email.ilike.%${sanitizedQuery}%`)
        .neq("id", user.id) // Exclude self
        .limit(10);

    if (error) {
        console.error("Search error:", error);
        return [];
    }

    const { data: myFriendships } = await supabase
        .from("friendships")
        .select("*")
        .or(`user_id.eq.${user.id},friend_id.eq.${user.id}`);

    const results: UserResult[] = profiles.map((profile) => {
        let status: UserResult["friendship_status"] = "none";

        const friendship = myFriendships?.find(
            (f) =>
                (f.user_id === user.id && f.friend_id === profile.id) ||
                (f.friend_id === user.id && f.user_id === profile.id)
        );

        if (friendship) {
            if (friendship.status === "accepted") {
                status = "accepted";
            } else if (friendship.user_id === user.id) {
                status = "sent";
            } else {
                status = "pending";
            }
        }

        return {
            ...profile,
            friendship_status: status,
        };
    });

    return results;
}

export async function sendFriendRequest(targetUserId: string) {
    try {
        const supabase = await createClient();
        const {
            data: { user },
        } = await supabase.auth.getUser();

        if (!user) {
            console.error("sendFriendRequest: No user found");
            throw new Error("Unauthorized");
        }

        if (user.id === targetUserId) {
            return { error: "Cannot add yourself" };
        }

        // Check if exists
        const { data: existing, error: checkError } = await supabase
            .from("friendships")
            .select("*")
            .or(
                `and(user_id.eq.${user.id},friend_id.eq.${targetUserId}),and(user_id.eq.${targetUserId},friend_id.eq.${user.id})`
            )
            .maybeSingle();

        if (checkError) {
            console.error("sendFriendRequest: Check error:", checkError);
            return { error: "Database check failed" };
        }

        if (existing) {
            return { error: "Friendship already exists or pending" };
        }

        const { error: insertError } = await supabase.from("friendships").insert({
            user_id: user.id,
            friend_id: targetUserId,
            status: "pending",
        });

        if (insertError) {
            console.error("sendFriendRequest: Insert error:", insertError);
            return { error: insertError.message };
        }

        // 🔔 TRIGGER NOTIFICATION HERE 🔔
        await notifyUserSafely(
            targetUserId,
            "👋 New Friend Request",
            "Someone wants to split bills with you on PuffPay!"
        );

        revalidatePath("/friends/add");
        return { success: true };
    } catch (err) {
        console.error("sendFriendRequest: Unexpected error:", err);
        return { error: "Unexpected server error" };
    }
}

export async function getFriendRequests() {
    const supabase = await createClient();
    const {
        data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
        return [];
    }

    const { data, error } = await supabase
        .from("friendships")
        .select(`
      id,
      user_id,
      created_at,
      user:profiles!friendships_user_id_fkey(id, username, avatar_url)
    `)
        .eq("friend_id", user.id)
        .eq("status", "pending");

    if (error) {
        console.error("getFriendRequests error:", error);
        return [];
    }

    return data.map((item) => ({
        id: item.id, // request id
        sender: item.user,
        created_at: item.created_at,
    }));
}

export async function getSentRequests() {
    const supabase = await createClient();
    const {
        data: { user },
    } = await supabase.auth.getUser();

    if (!user) return [];

    const { data, error } = await supabase
        .from("friendships")
        .select(`
            id,
            friend_id,
            created_at,
            friend:profiles!friendships_friend_id_fkey(id, username, avatar_url)
        `)
        .eq("user_id", user.id)
        .eq("status", "pending");

    if (error) {
        console.error("getSentRequests error:", error);
        return [];
    }

    return data.map((item) => ({
        id: item.id,
        recipient: item.friend,
        created_at: item.created_at,
    }));
}

export async function getMyFriends() {
    const supabase = await createClient();
    const {
        data: { user },
    } = await supabase.auth.getUser();

    if (!user) return [];

    const { data, error } = await supabase
        .from("friendships")
        .select(`
            id,
            user_id,
            friend_id,
            is_favorite,
            created_at,
            friend:profiles!friendships_friend_id_fkey(id, username, avatar_url)
        `)
        .eq("status", "accepted")
        .eq("user_id", user.id);

    if (error) return [];

    return (data as FriendshipWithFriendRow[]).flatMap((f) => {
        const friendProfile = Array.isArray(f.friend) ? f.friend[0] : f.friend;
        if (!friendProfile) return [];
        return [{
            ...friendProfile,
            friendship_id: f.id,
            is_favorite: f.is_favorite,
            created_at: f.created_at
        }];
    });
}

export async function toggleFavoriteStatus(friendshipId: string, currentStatus: boolean) {
    const supabase = await createClient();
    const {
        data: { user },
    } = await supabase.auth.getUser();

    if (!user) throw new Error("Unauthorized");

    const { error } = await supabase
        .from("friendships")
        .update({ is_favorite: !currentStatus })
        .eq("id", friendshipId)
        .eq("user_id", user.id); // Security: only update my own friendship record

    if (error) {
        console.error("toggleFavoriteStatus error:", error);
        return { error: error.message };
    }

    revalidatePath("/friends");
    return { success: true };
}


export async function acceptFriendRequest(requestId: string) {
    const supabase = await createClient();
    const {
        data: { user },
    } = await supabase.auth.getUser();

    if (!user) throw new Error("Unauthorized");

    // 1. Update status to accepted
    const { error, data: existingRequest } = await supabase
        .from("friendships")
        .update({ status: "accepted" })
        .eq("id", requestId)
        .eq("friend_id", user.id) // Security check: Ensure I am the recipient
        .select()
        .single();

    if (error) return { error: error.message };

    // 2. Insert Reverse Record (Bidirectional)
    if (existingRequest) {
        const originalSenderId = existingRequest.user_id;

        const { data: reverseCheck } = await supabase
            .from("friendships")
            .select("id")
            .match({ user_id: user.id, friend_id: originalSenderId })
            .single();

        if (!reverseCheck) {
            await supabase.from("friendships").insert({
                user_id: user.id,
                friend_id: originalSenderId,
                status: "accepted"
            });

            // 🔔 TRIGGER NOTIFICATION HERE 🔔
            // Only notify if we successfully complete the friendship loop!
            await notifyUserSafely(
                originalSenderId,
                "🤝 Friend Request Accepted",
                "Your friend accepted your request. You can now split bills!"
            );
        }
    }

    revalidatePath("/friends");
    revalidatePath("/dashboard");
    return { success: true };
}

export async function ignoreFriendRequest(requestId: string) {
    const supabase = await createClient();
    const {
        data: { user },
    } = await supabase.auth.getUser();

    if (!user) throw new Error("Unauthorized");

    await supabase
        .from("friendships")
        .delete()
        .eq("id", requestId)
        .eq("friend_id", user.id);

    revalidatePath("/friends");
}