import { BadRequestException, ConflictException } from "@nestjs/common";
import { findContracts, type TenantTx } from "@designos/db";
import { milestonesOf } from "./contract-plan.js";

/** The line of a contract's payment schedule that something names, as it is kept next to it. */
export interface NamedPaymentLine {
  contractId: string | null;
  paymentLine: number | null;
  /** The line's label as it was when it was chosen. */
  paymentLabel: string | null;
}

/**
 * Checks the payment line a production order or a task of the schedule names (P5-Q9): the contract is the
 * project's and is signed, and its payment schedule has that line. Nothing named gives nothing back.
 */
export async function namedPaymentLine(
  tx: TenantTx,
  projectId: string,
  named: { contractId?: string | null | undefined; paymentLine?: number | null | undefined },
): Promise<NamedPaymentLine> {
  if (named.contractId == null || named.paymentLine == null)
    return { contractId: null, paymentLine: null, paymentLabel: null };
  const [contract] = await findContracts(tx, { id: named.contractId });
  if (contract?.projectId !== projectId)
    throw new BadRequestException({ code: "no_such_contract", message: "This project has no such contract" });
  if (contract.status !== "signed")
    throw new ConflictException({ code: "contract_not_signed", message: "The contract is not signed" });
  const line = milestonesOf(contract)[named.paymentLine];
  if (!line)
    throw new BadRequestException({
      code: "no_such_payment_line",
      message: "The contract's payment schedule has no such line",
    });
  return { contractId: contract.id, paymentLine: named.paymentLine, paymentLabel: line.label };
}
