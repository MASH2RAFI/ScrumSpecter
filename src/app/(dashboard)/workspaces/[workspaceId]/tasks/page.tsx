import { redirectIfSignedOut } from "@/features/auth/queries";
import { TaskViewSwitcher } from "@/features/tasks/components/task-view-switcher";

const TasksPage = async () => {
    await redirectIfSignedOut();
    return (
        <div className="h-full flex flex-col">
            <TaskViewSwitcher />
        </div>
    );
}

export default TasksPage;