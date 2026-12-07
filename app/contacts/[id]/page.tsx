import ContactView from "./view";

export const metadata = { title: "Contact · Overlap" };
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ContactView id={id} key={id} />;
}
