import React, { useMemo, useRef } from 'react';

export interface CodeEditorProps {
  value: string;
  onChange?: (val: string) => void;
  readOnly?: boolean;
  placeholder?: string;
  errorLine?: number | null;
  wordWrap?: boolean;
  className?: string;
  minHeight?: string;
  ariaLabel?: string;
}

export const CodeEditor: React.FC<CodeEditorProps> = ({
  value,
  onChange,
  readOnly = false,
  placeholder,
  errorLine = null,
  wordWrap = false,
  className = '',
  minHeight = '160px',
  ariaLabel,
}) => {
  const gutterRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const lineCount = useMemo(() => {
    if (!value) {
      return 1;
    }
    let count = 1;
    for (let i = 0; i < value.length; i += 1) {
      if (value.charCodeAt(i) === 10) {
        count += 1;
      }
    }
    return count;
  }, [value]);

  const handleScroll = () => {
    if (gutterRef.current && textareaRef.current) {
      gutterRef.current.scrollTop = textareaRef.current.scrollTop;
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (readOnly || !onChange) {
      return;
    }
    if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      const target = e.currentTarget;
      const start = target.selectionStart;
      const end = target.selectionEnd;
      const next = `${value.slice(0, start)}  ${value.slice(end)}`;
      onChange(next);
      requestAnimationFrame(() => {
        if (textareaRef.current) {
          textareaRef.current.selectionStart = start + 2;
          textareaRef.current.selectionEnd = start + 2;
        }
      });
    }
  };

  const lineNumbers = useMemo(() => {
    const arr: number[] = new Array(lineCount);
    for (let i = 0; i < lineCount; i += 1) {
      arr[i] = i + 1;
    }
    return arr;
  }, [lineCount]);

  return (
    <div
      className={`relative flex overflow-hidden rounded-md border border-[var(--border-default)] bg-[var(--bg-input)] focus-within:border-[var(--border-focus)] ${className}`}
      style={{ minHeight }}
    >
      {/* Line number gutter */}
      <div
        ref={gutterRef}
        aria-hidden="true"
        className="shrink-0 overflow-hidden border-r border-[var(--border-subtle)] bg-[var(--bg-surface)] py-2 pr-2 pl-2.5 text-right font-mono-tabular text-[12px] leading-[1.55] text-[var(--text-muted)] select-none"
        style={{ minWidth: `${Math.max(2, String(lineCount).length) * 0.65 + 1.25}rem` }}
      >
        {lineNumbers.map((num) => {
          const isError = errorLine !== null && errorLine === num;
          return (
            <div
              key={num}
              style={
                isError
                  ? {
                      color: 'var(--status-error)',
                      fontWeight: 600,
                      backgroundColor: 'var(--status-error-bg)',
                    }
                  : undefined
              }
              className={isError ? '-mr-2 pr-2 -ml-2.5 pl-2.5' : undefined}
            >
              {num}
            </div>
          );
        })}
      </div>

      {/* Textarea */}
      <textarea
        ref={textareaRef}
        value={value}
        onChange={(e) => onChange?.(e.target.value)}
        onScroll={handleScroll}
        onKeyDown={handleKeyDown}
        readOnly={readOnly}
        placeholder={placeholder}
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        aria-label={ariaLabel}
        wrap={wordWrap ? 'soft' : 'off'}
        className={`h-full w-full flex-1 resize-none border-0 bg-transparent px-3 py-2 font-mono-tabular text-[12px] leading-[1.55] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none ${
          wordWrap ? 'whitespace-pre-wrap break-words' : 'whitespace-pre overflow-x-auto'
        }`}
        style={{ minHeight }}
      />
    </div>
  );
};
