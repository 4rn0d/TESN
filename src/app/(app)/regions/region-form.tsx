import type { RegionConfig } from "@/config/schema";
import { Field, Grid, Hidden, Submit } from "../../ui";

/** Add (no region) or edit a region's key, name, rank and title pattern. */
export function RegionForm({ action, region }: { action: (f: FormData) => Promise<void>; region?: RegionConfig }) {
  return (
    <form action={action} className="flex flex-col gap-3">
      <Hidden name="original" value={region?.key ?? ""} />
      <Grid cols={4}>
        <Field label="Name" name="name" defaultValue={region?.name} placeholder="EMEA" />
        <Field label="Key" name="key" defaultValue={region?.key} mono placeholder="emea" hint="Used in exports and overrides" />
        <Field label="Rank" name="rank" type="number" min={0} defaultValue={region?.rank} hint="0 = above all" />
        <Field label="Title pattern" name="pattern" defaultValue={region?.pattern} mono placeholder="\bEMEA\b" hint="Regex, case-insensitive" />
      </Grid>
      <div>
        <Submit tone={region ? "quiet" : "primary"}>{region ? "Save region" : "Add region"}</Submit>
      </div>
    </form>
  );
}
