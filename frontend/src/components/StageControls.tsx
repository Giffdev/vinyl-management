import type { LucideIcon } from "lucide-react";
import type { ButtonHTMLAttributes, ReactNode } from "react";

interface StageControlButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type"> {
  icon: LucideIcon;
  label: string;
}

/** One action in the stage control row: an icon plus a short visible label, so it can be found without hovering. */
export function StageControlButton({ icon: Icon, label, className, ...rest }: StageControlButtonProps) {
  return (
    <button
      type="button"
      className={className ? `stage-control-btn ${className}` : "stage-control-btn"}
      {...rest}
    >
      <Icon aria-hidden="true" className="h-3 w-3 shrink-0" />
      <span>{label}</span>
    </button>
  );
}

interface StageControlGroupProps {
  /** Caption shown beside the buttons and used for the group's accessible name, e.g. "Sleeve" or "Case". */
  label: string;
  testId: string;
  className?: string;
  children: ReactNode;
}

export function StageControlGroup({ label, testId, className, children }: StageControlGroupProps) {
  return (
    <div
      role="group"
      aria-label={`${label} controls`}
      data-testid={testId}
      className={className ? `stage-control-group ${className}` : "stage-control-group"}
    >
      <span aria-hidden="true" className="stage-control-caption">
        {label}
      </span>
      <div className="stage-control-actions">{children}</div>
    </div>
  );
}
