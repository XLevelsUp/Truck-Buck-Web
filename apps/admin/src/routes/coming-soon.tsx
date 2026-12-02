import { PageHeader } from "@/components/page-header";

/** A module the role can see, whose working screen arrives in a later phase. */
export function ComingSoonPage({
  title,
  phase,
  summary,
}: {
  title: string;
  phase: number;
  summary: string;
}) {
  return (
    <>
      <PageHeader title={title} description={`Arrives in phase ${phase}.`} />
      <p className="max-w-prose rounded-lg border bg-surface p-3 text-sm text-muted-foreground">
        {summary}
      </p>
    </>
  );
}
