import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import type { ComponentProps, ReactElement, ReactNode } from 'react';

type BuildTooltipProps = {
  content: ReactNode;
  children: ReactElement;
  side?: ComponentProps<typeof TooltipContent>['side'];
  align?: ComponentProps<typeof TooltipContent>['align'];
  sideOffset?: ComponentProps<typeof TooltipContent>['sideOffset'];
  className?: string;
  disableHoverableContent?: boolean;
  onEscapeKeyDown?: ComponentProps<typeof TooltipContent>['onEscapeKeyDown'];
};

export function BuildTooltip({
  content,
  children,
  side = 'top',
  align = 'center',
  sideOffset = 10,
  className,
  disableHoverableContent,
  onEscapeKeyDown,
}: BuildTooltipProps): ReactElement {
  const tooltipKey = typeof content === 'string' ? content : undefined;
  return (
    <Tooltip key={tooltipKey} disableHoverableContent={disableHoverableContent}>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent
        side={side}
        align={align}
        sideOffset={sideOffset}
        collisionPadding={12}
        onEscapeKeyDown={onEscapeKeyDown}
        data-build-tooltip-passive={disableHoverableContent || undefined}
        className={cn('max-w-xs whitespace-pre-line text-[11px] leading-relaxed', className)}
      >
        {content}
      </TooltipContent>
    </Tooltip>
  );
}
