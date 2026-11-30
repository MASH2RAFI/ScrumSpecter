import { redirectIfSignedOut } from "@/features/auth/queries";
import { WorkspaceIdClient } from "./client";

const WorkspaceIdPage = async () => {
    await redirectIfSignedOut();

    return <WorkspaceIdClient />
};

export default WorkspaceIdPage;