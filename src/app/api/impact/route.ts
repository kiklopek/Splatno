import { getRequestIdentity } from "@/lib/auth";
import { snapshot } from "@/lib/pilot/usage";
export async function GET(request: Request) {
  return snapshot(request, await getRequestIdentity(), true);
}
