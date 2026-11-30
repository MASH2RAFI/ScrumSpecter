import { redirectIfSignedOut } from "@/features/auth/queries";
import { ProjectsClient } from "./client";

interface ProjectsPageProps {
    params: Promise<{
        workspaceId: string;
    }>;
}

// The projects load in the browser (saved on the device), so the page opens with the database down too
export default async function ProjectsPage(props: ProjectsPageProps) {
    const params = await props.params;
    await redirectIfSignedOut();

    return <ProjectsClient workspaceId={params.workspaceId} />;
}
