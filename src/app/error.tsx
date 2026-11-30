"use client";
import { Button } from "@/components/ui/button";
import { AlertTriangle } from "lucide-react";
import Link from "next/link";


const ErrorPage = () => {
    return (
        <div className="h-screen flex flex-col gap-y-4 items-center justify-center">
        <AlertTriangle className="size-10 text-muted-foreground"/>

        <p className="text-sm text-muted-foreground">
            Something went wrong
        </p>
        <p className="max-w-xs text-center text-xs text-muted-foreground">
            If the server is down, a page you haven&apos;t opened on this device can&apos;t be shown yet. Try again shortly.
        </p>

        <Button variant="secondary" size="sm">
            <Link href="/">
                Back to home
            </Link>
        </Button>
        </div>
    );
}

export default ErrorPage;