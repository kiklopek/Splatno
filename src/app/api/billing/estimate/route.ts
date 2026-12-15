import { estimate } from "@/lib/pilot/model";
import { getRequestIdentity } from "@/lib/auth";
export async function GET(request: Request) {
  if (!(await getRequestIdentity())) return new Response(null, { status: 401 });
  const query = new URL(request.url).searchParams;
  const counts = ["closed", "issued"].map((key) => query.get(key) ?? "");
  if (counts.some((x) => !/^\d{1,7}$/.test(x)))
    return Response.json(
      { error: "Zadejte počet uzavřených a vydaných faktur." },
      { status: 400 },
    );
  return Response.json({
    ...estimate(Number(counts[0]), Number(counts[1])),
    simulation: true,
  });
}
