import { Suspense } from "react";
import { requireUser } from "@/auth/dal";
import { importConfig } from "@/config/actions";
import { toYaml } from "@/config/io";
import { loadConfig } from "@/config/store";
import { Check, Code, Flash, Loading, Page, Section, Submit, TextArea } from "@/app/ui";
import { SETTINGS_TABS } from "@/app/(app)/sections";

export default function ConfigPage({ searchParams }: PageProps<"/settings/import">) {
  return (
    <Page
      title="Settings"
      tabs={SETTINGS_TABS}
      intro="The whole config as one YAML file: for backups, for moving to another host, or for sharing a setup."
    >
      <Suspense fallback={<Loading />}>
        <Body searchParams={searchParams} />
      </Suspense>
    </Page>
  );
}

async function Body({ searchParams }: Pick<PageProps<"/settings/import">, "searchParams">) {
  await requireUser();
  const { saved, error } = await searchParams;
  const yaml = toYaml(loadConfig());
  const link = "rounded-md border border-zinc-300 px-3 py-1.5 text-sm font-medium hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900";

  return (
    <>
      <Flash saved={saved} error={error} />

      <Section
        title="Export"
        intro="Accounts, sessions and the ErsatzTV API key are never included."
        actions={
          <div className="flex gap-2">
            <a href="/api/config/export?format=yaml" className={link}>
              Download YAML
            </a>
            <a href="/api/config/export?format=json" className={link}>
              JSON
            </a>
          </div>
        }
      >
        <pre className="max-h-96 overflow-auto rounded-md bg-zinc-50 p-3 font-mono text-xs dark:bg-zinc-900">{yaml}</pre>
      </Section>

      <Section
        title="Import"
        intro={
          <>
            Replaces the whole config. The file is checked first; if anything is wrong, nothing changes. To start
            from the VCT setup, import <Code>config/sample.yaml</Code> from the repo.
          </>
        }
      >
        <form action={importConfig} className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-zinc-600 dark:text-zinc-400">File (.yaml, .yml or .json)</span>
            <input type="file" name="file" accept=".yaml,.yml,.json,application/json,text/yaml" className="text-sm" />
          </label>
          <TextArea label="…or paste it here" name="text" rows={6} />
          <Check name="confirm" label="I understand this replaces the current config" />
          <div>
            <Submit>Import</Submit>
          </div>
        </form>
      </Section>
    </>
  );
}
