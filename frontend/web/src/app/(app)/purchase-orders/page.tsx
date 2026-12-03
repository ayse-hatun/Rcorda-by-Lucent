import { notFound, redirect } from "next/navigation";
import { PurchaseOrdersHub } from "@/components/purchase-orders-hub";
import { PageHeading } from "@/components/ui";
import { serverApi } from "@/lib/server-api";
import type { PurchaseOrderRecord, Supplier } from "@/lib/types";

export const dynamic = "force-dynamic";

export default async function PurchaseOrdersPage() {
  const [pos, suppliers, user] = await Promise.all([
    serverApi.purchaseOrders().catch(() => [] as PurchaseOrderRecord[]),
    serverApi.suppliers().catch(() => [] as Supplier[]),
    serverApi.me().catch(() => null),
  ]);

  if (user?.role === "STORES") {
    redirect("/app");
  }

  return (
    <div className="mx-auto max-w-[1080px] space-y-6">
      <PurchaseOrdersHub initialPOs={pos} suppliers={suppliers} user={user} />
    </div>
  );
}
