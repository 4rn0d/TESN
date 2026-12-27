import { Suspense } from "react";
import { ChannelLoading, ChannelShell, channelRequest, ScheduleSections } from "../parts";

export default function ChannelTab(props: PageProps<"/channels/[number]/schedule">) {
  return (
    <Suspense fallback={<ChannelLoading />}>
      <Body {...props} />
    </Suspense>
  );
}

async function Body(props: PageProps<"/channels/[number]/schedule">) {
  const { ctx, saved, error } = await channelRequest(props);
  return (
    <ChannelShell ctx={ctx} saved={saved} error={error}>
      <ScheduleSections ctx={ctx} />
    </ChannelShell>
  );
}
