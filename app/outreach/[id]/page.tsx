import Composer from "./composer";

export const metadata = { title: "Outreach draft · Overlap" };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <Composer id={id} key={id} />;
}
