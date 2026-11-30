import { redirectIfSignedOut } from "@/features/auth/queries";
import { ProjectIdClient } from "./client";

const ProjectIdPage = async () => {
    await redirectIfSignedOut();
    return <ProjectIdClient />
};

export default ProjectIdPage;