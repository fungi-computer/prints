import type { Story, StoryDefault } from "@ladle/react";
import { ReadmeFrame } from "../../../packages/caps/workbench/readme-frame.js";
import { PhotoWall } from "./prints.stories.js";
export default { title: "Prints" } satisfies StoryDefault;
export const ReadmeGallery: Story = () => (
  <ReadmeFrame>
    <PhotoWall />
  </ReadmeFrame>
);
ReadmeGallery.meta = {
  mockDate: "2026-12-05T09:20:00Z",
  width: 1280,
  readme: {
    height: 800,
    ready: "img",
    files: [
      "apps/prints/docs/media/gallery.png",
      "packages/oyster/docs/media/prints-gallery.png",
    ],
  },
};
export const ReadmePhone: Story = () => (
  <ReadmeFrame>
    <PhotoWall />
  </ReadmeFrame>
);
ReadmePhone.meta = {
  mockDate: "2026-12-05T09:20:00Z",
  width: 390,
  readme: {
    height: 844,
    ready: "img",
    files: ["apps/prints/docs/media/gallery-phone.png"],
  },
};
