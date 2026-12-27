import { Suspense } from "react";
import { ChannelLoading, ChannelShell, channelRequest, PoolsSection } from "../parts";

export default function ChannelTab(props: PageProps<"/channels/[number]/pools">) {
  return (
    <Suspense fallback={<ChannelLoading />}>
      <Body {...props} />
    </Suspense>
  );
}

async function Body(props: PageProps<"/channels/[number]/pools">) {
  const { ctx, saved, error } = await channelRequest(props);
  return (
    <ChannelShell ctx={ctx} saved={saved} error={error}>
      <PoolsSection ctx={ctx} />
    </ChannelShell>
  );
}
