import { useAppQuery } from "@/lib/use-app-query";
import { ApiError } from "@/lib/api-error";
import { client } from "@/lib/rpc";

interface UseGetRoutinesProps {
    workspaceId: string;
}

export const routinesKey = (workspaceId: string) => ["routines", workspaceId] as const;

// Also used to load the page's data ahead of time (features/workspaces/hooks/use-warm-pages.ts)
export const fetchRoutines = async (workspaceId: string) => {
    const response = await client.api.routines.$get({ query: { workspaceId } });
    if (!response.ok) {
        throw new ApiError("Failed to fetch routines", response.status);
    }
    const { data } = await response.json();
    return data;
};

export const useGetRoutines = ({ workspaceId }: UseGetRoutinesProps) => {
    return useAppQuery({
        queryKey: routinesKey(workspaceId),
        // Skip the request until the route has an id (e.g. no workspace selected yet)
        enabled: Boolean(workspaceId),
        queryFn: () => fetchRoutines(workspaceId),
    });
};
