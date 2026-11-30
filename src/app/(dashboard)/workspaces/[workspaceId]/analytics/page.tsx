import { redirectIfSignedOut } from "@/features/auth/queries";
import { AnalyticsClient } from "./client";

const AnalyticsPage = async () => {
    await redirectIfSignedOut();

    return <AnalyticsClient />
};

export default AnalyticsPage;
