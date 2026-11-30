
import { AlertTriangle } from "lucide-react";

interface PageErrorProps {
    message: string;
}

export const PageError = ({
    message = "Something went wrong",
}: PageErrorProps) => {
    return (
        <div className="flex flex-col items-center justify-center h-full">
            <AlertTriangle className="size-6 text-muted-foreground mb-2" />
            <p className="text-sm font-medium text-muted-foreground">
                {message}
            </p>
            <p className="mt-1 max-w-xs text-center text-xs text-muted-foreground">
                If the server is down, a page you haven&apos;t opened on this device can&apos;t be shown yet. Try again shortly.
            </p>
        </div>
    );
};