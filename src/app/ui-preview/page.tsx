import { notFound } from "next/navigation";
import Preview from "./preview";

export default async function PreviewPage({
  searchParams,
}: {
  searchParams: Promise<{ screen?: string; scenario?: string }>;
}) {
  if (
    process.env.NODE_ENV !== "development" &&
    process.env.VERCEL_ENV !== "preview"
  ) {
    notFound();
  }
  return <Preview initial={await searchParams} />;
}
