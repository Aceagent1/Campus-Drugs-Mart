import { NextResponse } from "next/server";
import { getRepositories } from "@/lib/adapters";
import { requireAuth } from "@/lib/auth/guard";
import { maskPhone } from "@/lib/security/crypto";

export const dynamic = "force-dynamic";

export async function GET() {
  const guard = await requireAuth("admin");
  if (guard.error) return guard.error;
  const repos = getRepositories();
  const [referrals, uses] = await Promise.all([repos.listReferrals(), repos.listReferralUses()]);
  return NextResponse.json({
    ok: true,
    data: {
      referrals: referrals.map((item) => ({ ...item, ownerPhone: maskPhone(item.ownerPhone) })),
      uses: uses.map((item) => ({ ...item, friendPhone: maskPhone(item.friendPhone) })),
      totalCreditPaise: referrals.reduce((sum, item) => sum + item.creditPaise, 0),
      totalDiscountPaise: uses.reduce((sum, item) => sum + item.discountPaise, 0),
    },
  });
}
