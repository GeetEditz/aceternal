// @vitest-environment jsdom
import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { Markdown } from "./Markdown";

describe("Markdown", () => {
  it("renders headings, lists, code, bold and links", () => {
    const { container } = render(
      <Markdown text={"## Plan\n**What it is:** a web app.\n\n- one `a.py`\n- two\n\n1. first\n2. second\n\n```py\nprint(1)\n```\n[docs](https://example.com)"} />,
    );
    expect(container.querySelector("strong")?.textContent).toBe("What it is:");
    expect(container.querySelectorAll("ul li")).toHaveLength(2);
    expect(container.querySelectorAll("ol li")).toHaveLength(2);
    expect(container.querySelector("pre code")?.textContent).toBe("print(1)");
    expect(container.querySelector("li code")?.textContent).toBe("a.py");
    expect(container.querySelector("a")?.getAttribute("href")).toBe("https://example.com");
  });

  it("never renders raw HTML or unsafe links, and copes with half-streamed text", () => {
    const { container } = render(<Markdown text={'<img src=x onerror="alert(1)"> [x](javascript:alert(1)) ```py\nprint('} />);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).toContain("<img");
  });
});
