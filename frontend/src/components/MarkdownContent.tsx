import React, { useEffect, useRef } from 'react';
import type { MindMapDoc } from '../types';
import { renderMarkdownToElement, type ResolvedRefDisplay } from '../lib/markdown';

interface MarkdownContentProps {
  source: string;
  doc?: MindMapDoc;
  contextNodeId?: string;
  sectionNum?: number;
  idPrefix?: string;
  className?: string;
  onRefClick?: (resolved: ResolvedRefDisplay) => void;
  highlights?: Array<{ threadId: string; text: string }>;
  onHighlightClick?: (threadId: string) => void;
}

export const MarkdownContent: React.FC<MarkdownContentProps> = ({
  source,
  doc,
  contextNodeId,
  sectionNum,
  idPrefix,
  className = '',
  onRefClick,
  highlights,
  onHighlightClick,
}) => {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!ref.current) return;
    renderMarkdownToElement(ref.current, source, {
      doc,
      contextNodeId,
      sectionNum,
      idPrefix,
      onRefClick,
      highlights,
      onHighlightClick,
    });
  }, [source, doc, contextNodeId, sectionNum, idPrefix, onRefClick, highlights, onHighlightClick]);

  return <div ref={ref} className={`md-body ${className}`.trim()} />;
};
