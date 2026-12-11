import { DomainError } from "./errors";

export type ProjectStatus =
  | "draft"
  | "published"
  | "in_negotiation"
  | "contracted"
  | "completed"
  | "disputed"
  | "cancelled"
  | "expired";

const PROJECT_TRANSITIONS: Record<ProjectStatus, readonly ProjectStatus[]> = {
  draft: ["published", "cancelled"],
  published: ["in_negotiation", "contracted", "cancelled", "expired"],
  in_negotiation: ["contracted", "published", "cancelled"],
  contracted: ["completed", "disputed", "cancelled"],
  disputed: ["completed", "cancelled"],
  completed: [],
  cancelled: [],
  expired: [],
};

export function assertProjectTransition(from: ProjectStatus, to: ProjectStatus) {
  if (!PROJECT_TRANSITIONS[from].includes(to)) {
    throw new DomainError(
      "CONFLICT_STATE",
      `Transición de proyecto inválida: ${from} -> ${to}`
    );
  }
}

export type ProposalStatus = "submitted" | "shortlisted" | "accepted" | "rejected" | "withdrawn";

const PROPOSAL_TRANSITIONS: Record<ProposalStatus, readonly ProposalStatus[]> = {
  submitted: ["shortlisted", "rejected", "withdrawn", "accepted"],
  shortlisted: ["accepted", "rejected", "withdrawn"],
  accepted: [],
  rejected: [],
  withdrawn: [],
};

export function assertProposalTransition(from: ProposalStatus, to: ProposalStatus) {
  if (!PROPOSAL_TRANSITIONS[from].includes(to)) {
    throw new DomainError("CONFLICT_STATE", `Transición de propuesta inválida: ${from} -> ${to}`);
  }
}

export type MilestoneStatus =
  | "pending"
  | "funded"
  | "in_progress"
  | "submitted_for_review"
  | "changes_requested"
  | "approved"
  | "released"
  | "disputed"
  | "refunded"
  | "partially_refunded";

const MILESTONE_TRANSITIONS: Record<MilestoneStatus, readonly MilestoneStatus[]> = {
  pending: ["funded", "in_progress"],
  funded: ["in_progress", "refunded"],
  in_progress: ["submitted_for_review", "disputed"],
  submitted_for_review: ["approved", "changes_requested", "disputed"],
  changes_requested: ["submitted_for_review", "disputed"],
  approved: ["released"],
  disputed: ["released", "refunded", "partially_refunded"],
  released: [],
  refunded: [],
  partially_refunded: [],
};

export function assertMilestoneTransition(from: MilestoneStatus, to: MilestoneStatus) {
  if (!MILESTONE_TRANSITIONS[from].includes(to)) {
    throw new DomainError("CONFLICT_STATE", `Transición de hito inválida: ${from} -> ${to}`);
  }
}
