import { Suspense } from "react";
import { ChannelLoading, ChannelShell, channelRequest, LiveSection } from "./parts";

export default function ChannelTab(props: PageProps<"/channels/[number]">) {
  return (
    <Suspense fallback={<ChannelLoading />}>
      <Body {...props} />
    </Suspense>
  );
}

async function Body(props: PageProps<"/channels/[number]">) {
  const { ctx, saved, error } = await channelRequest(props);
  return (
    <ChannelShell ctx={ctx} saved={saved} error={error}>
      <LiveSection ctx={ctx} />
    </ChannelShell>
  );
}
