
import { redirectIfSignedOut } from "@/features/auth/queries";
import { RoutinesClient } from "./client";

const RoutinesPage = async () => {
    await redirectIfSignedOut();

    return <RoutinesClient />;
};

export default RoutinesPage;
