import { redirectIfSignedOut } from "@/features/auth/queries";
import { RequestsClient } from "./client";

const RequestsPage = async () => {
    await redirectIfSignedOut();

    return <RequestsClient />;
};

export default RequestsPage;
