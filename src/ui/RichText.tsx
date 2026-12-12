import { memo, type ComponentProps } from "react";
import Markdown, { type ExtraProps } from "react-markdown";
import remarkGfm from "remark-gfm";
import { CopyButton } from "./CopyButton.tsx";

type Node = ExtraProps["node"];
const plainText = (node: Node | NonNullable<Node>["children"][number]): string =>
  !node ? "" : node.type === "text" ? node.value : "children" in node ? node.children.map(plainText).join("") : "";

/** Only absolute links open. A relative one points at a file on the computer, which the phone cannot reach. */
function RichLink({ href, children }: ComponentProps<"a">) {
  return href && /^(https?:|mailto:)/i.test(href) ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> : <span>{children}</span>;
}
function CodeBlock({ node, children }: ComponentProps<"pre"> & ExtraProps) {
  return (
    <figure className="code-block">
      <pre>{children}</pre>
      <figcaption><CopyButton className="link" text={plainText(node).replace(/\n$/, "")} label="Copy code" /></figcaption>
    </figure>
  );
}
const components = {
  a: RichLink,
  pre: CodeBlock,
  table: ({ children }: ComponentProps<"table">) => <div className="table"><table>{children}</table></div>,
  // The gateway's content policy blocks remote images, and loading one would tell its host that you read the message.
  img: ({ alt, src }: ComponentProps<"img">) => <RichLink href={typeof src === "string" ? src : undefined}>[Image: {alt || "no description"}]</RichLink>,
};
const plugins = [remarkGfm];

/** Markdown without raw HTML. Memoized because every snapshot re-renders the whole conversation. */
export const RichText = memo(function RichText({ text }: { text: string }) {
  return <div className="rich"><Markdown remarkPlugins={plugins} components={components}>{text}</Markdown></div>;
});
