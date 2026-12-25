// Gráfico do diário isolado para carregar só quando a secção aparece
// (recharts é pesado e não pode pesar no arranque da página).
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip } from "recharts";

export default function DiarioBarChart({
  data,
  dataKey,
  fill,
}: {
  data: Array<Record<string, unknown>>;
  dataKey: string;
  fill: string;
}) {
  return (
    <div className="h-48">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data}>
          <CartesianGrid strokeDasharray="4 4" vertical={false} stroke="rgba(0,0,0,0.08)" />
          <XAxis
            dataKey="dia"
            tick={{ fontSize: 11, fill: "rgba(0,0,0,0.55)", fontWeight: "600" }}
            axisLine={false}
            tickLine={false}
            dy={10}
          />
          <YAxis hide />
          <Tooltip
            cursor={{ fill: "rgba(0,0,0,0.05)", radius: [8, 8, 8, 8] }}
            contentStyle={{
              backgroundColor: "rgba(255,255,255,0.82)",
              backdropFilter: "blur(16px) saturate(150%)",
              borderRadius: "16px",
              border: "1px solid rgba(0,0,0,0.08)",
              fontSize: "12px",
              color: "#000000",
              boxShadow: "0 12px 32px rgba(0,0,0,0.16)",
            }}
          />
          <Bar dataKey={dataKey} isAnimationActive animationBegin={0} animationDuration={900} animationEasing="ease-out" fill={fill} radius={[7, 7, 7, 7]} barSize={22} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
