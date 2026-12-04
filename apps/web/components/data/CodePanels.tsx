import { Tabs } from "@chronoseal/ui";

const TS = `import { Chronoseal } from "@chronoseal/sdk";

const cs = await Chronoseal.fromEnv();
const { subId } = await cs.buyer.subscribe({ channelId: 12n, maxPriceUsdg: "25" });

cs.buyer.stream((call) => {
  // Each call is opened locally and checked against its onchain fingerprint.
  console.log(call.symbol, call.probUp, call.verified);
}, { subId });`;

const PY = `from chronoseal import Chronoseal

cs = Chronoseal.from_env()
sub = cs.buyer.subscribe(channel_id=12, max_price_usdg="25")

for call in cs.buyer.stream(sub_id=sub["subId"]):
    # Opened locally and checked against its onchain fingerprint.
    print(call.symbol, call.prob_up, call.verified)`;

const MCP = `{
  "mcpServers": {
    "chronoseal": {
      "command": "npx",
      "args": ["-y", "@chronoseal/mcp"],
      "env": {
        "CHRONOSEAL_API_URL": "https://api.example.com/v1",
        "CHRONOSEAL_MAX_SPEND_USDG_PER_DAY": "100"
      }
    }
  }
}`;

function Code({ code }: { code: string }) {
  return (
    <pre className="night overflow-x-auto rounded-lg border border-night-rule p-6 t-data-s leading-relaxed text-night-ink [box-shadow:var(--shadow-2)]">
      <code>{code}</code>
    </pre>
  );
}

/** How an agent subscribes and reads calls, in TypeScript, Python and as an MCP server. */
export function CodePanels() {
  return (
    <Tabs
      defaultValue="ts"
      tabs={[
        { value: "ts", label: "TypeScript", content: <Code code={TS} /> },
        { value: "py", label: "Python", content: <Code code={PY} /> },
        { value: "mcp", label: "MCP", content: <Code code={MCP} /> },
      ]}
    />
  );
}
