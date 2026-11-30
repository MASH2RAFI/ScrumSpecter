import { redirectIfSignedOut } from "@/features/auth/queries";
import { TaskIdClient } from "./client";

const TaskIdPage = async () => {
    await redirectIfSignedOut();

    return (
        <TaskIdClient />
    );
}

export default TaskIdPage;
