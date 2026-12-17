import { memo, type ReactNode } from "react";
import Markdown, { type MarkdownToJSX } from "markdown-to-jsx/react";
import "./chat-markdown.css";

function ChatLink({ href, children }: { href?: string; children?: ReactNode }) {
  if (href && URL.canParse(href)) {
    const url = new URL(href);
    if (url.protocol === "https:") {
      return (
        <a href={url.href} target="_blank" rel="noopener noreferrer">
          {children}
        </a>
      );
    }
  }
  return <span title={href}>{children}</span>;
}

const options: MarkdownToJSX.Options = {
  disableParsingRawHTML: true,
  disableFrontmatter: true,
  forceBlock: true,
  forceWrapper: true,
  wrapper: "div",
  overrides: {
    a: ChatLink,
    // Reading a transcript should never fetch an embedded image.
    img: ({ alt }: { alt?: string }) => <span>{alt}</span>,
    input: ({ checked }: { checked?: boolean }) => (
      <input type="checkbox" checked={!!checked} disabled />
    ),
    table: ({ children }: { children?: ReactNode }) => (
      <div className="inline-chat-table-scroll">
        <table>{children}</table>
      </div>
    ),
  },
};

export const ChatMarkdown = memo(function ChatMarkdown({
  text,
}: {
  text: string;
}) {
  return (
    <Markdown className="inline-chat-markdown" options={options}>
      {text}
    </Markdown>
  );
});
