import { Node, mergeAttributes } from "@tiptap/core";
import { ReactNodeViewRenderer } from "@tiptap/react";
import { MaterialLinkComponent } from "./MaterialLinkComponent";

export const MaterialLink = Node.create({
  name: "materialLink",
  group: "inline",
  inline: true,
  selectable: true,
  draggable: true,
  atom: true,

  addAttributes() {
    return {
      fileName: {
        default: null,
      },
      filePath: {
        default: null,
      },
      itemType: {
        default: "file",
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: "material-link",
      },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return ["material-link", mergeAttributes(HTMLAttributes)];
  },

  addNodeView() {
    return ReactNodeViewRenderer(MaterialLinkComponent);
  },
});
