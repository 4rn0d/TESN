import { Suspense } from "react";
import { ChannelLoading, ChannelShell, channelRequest, SettingsSections } from "../parts";

export default function ChannelTab(props: PageProps<"/channels/[number]/settings">) {
  return (
    <Suspense fallback={<ChannelLoading />}>
      <Body {...props} />
    </Suspense>
  );
}

async function Body(props: PageProps<"/channels/[number]/settings">) {
  const { ctx, saved, error } = await channelRequest(props);
  return (
    <ChannelShell ctx={ctx} saved={saved} error={error}>
      <SettingsSections ctx={ctx} />
    </ChannelShell>
  );
}
