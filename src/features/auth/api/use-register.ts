import { useMutation, useQueryClient } from "@tanstack/react-query";
import { InferRequestType, InferResponseType } from "hono";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { client } from "@/lib/rpc";
import { SERVER_DOWN_MESSAGE } from "@/lib/server-status";
import { clearPersistedCache } from "@/lib/query-cache";

type ResponseType = InferResponseType<typeof client.api.auth.register["$post"]>;
type RequestType = InferRequestType<typeof client.api.auth.register["$post"]>;

export const useRegister = (next?: string | null) => {
    const router = useRouter();
    const queryClient = useQueryClient();

    return useMutation<ResponseType, Error, RequestType>({
        mutationFn: async ({ json }) => {
            // A server that is down, or no answer at all, is not "Registration failed"
            const response = await client.api.auth.register["$post"]({ json }).catch(() => { throw new Error(SERVER_DOWN_MESSAGE); });
            if (response.status >= 500) throw new Error(SERVER_DOWN_MESSAGE);
            if (!response.ok) {
                const body = await response.json().catch(() => ({})) as { error?: string };
                throw new Error(body.error === "Invalid credentials" ? "Wrong email or password" : body.error ?? "Registration failed");
            }
            return await response.json();
        },
        onSuccess: () => {
            // Start clean: nothing cached from whoever used this browser before
            clearPersistedCache();
            queryClient.clear();
            toast.success("Registration successful");
            if (next) {
                router.replace(next);
            } else {
                // The sign-in page sends a signed-in visitor home
                router.refresh();
            }
            queryClient.invalidateQueries({ queryKey: ["current"] });
        },
        onError: (error) => {
            toast.error(error.message);
        },
    });
};
