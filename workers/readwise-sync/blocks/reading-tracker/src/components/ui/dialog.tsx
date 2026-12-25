import { useCallback, type ComponentPropsWithoutRef } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";

import { placeNear } from "@/lib/place";
import { cn } from "@/lib/utils";

// Not the reading page's dialog. A block's iframe is as tall as its content, so the middle of its
// viewport can be far off screen. This one opens level with whatever was just clicked. It is also
// non-modal, because Radix's modal scroll lock would stop the Notion page scrolling under the pointer.

const GAP = 16;
const TALLEST = 680;
let lastY = 0;
document.addEventListener("pointerdown", event => { lastY = event.pageY; }, true);
document.addEventListener("keydown", event => {
  const box = event.target instanceof Element && event.target.getBoundingClientRect();
  if (box) lastY = box.top + window.scrollY + box.height / 2;
}, true);

const Dialog = (props: ComponentPropsWithoutRef<typeof DialogPrimitive.Root>) => <DialogPrimitive.Root modal={false} {...props} />;
const DialogTitle = DialogPrimitive.Title;

function DialogContent({ className, children, ...props }: ComponentPropsWithoutRef<typeof DialogPrimitive.Content>) {
  const place = useCallback((el: HTMLDivElement | null) => {
    if (!el) return;
    const room = document.getElementById("root")!.offsetHeight;
    el.style.maxHeight = `${Math.min(TALLEST, room - GAP * 2)}px`;
    el.style.top = `${placeNear(lastY, el.offsetHeight, room, GAP)}px`;
  }, []);
  return (
    <DialogPrimitive.Portal>
      <div aria-hidden="true" className="absolute inset-x-0 top-0 z-50 rounded-xl bg-black/80" style={{ height: document.getElementById("root")!.offsetHeight }} />
      <DialogPrimitive.Content
        ref={place}
        onOpenAutoFocus={event => { event.preventDefault(); (event.currentTarget as HTMLElement | null)?.focus({ preventScroll: true }); }}
        className={cn("absolute inset-x-4 z-50 mx-auto grid max-w-md gap-4 overflow-y-auto rounded-lg border bg-background p-6 shadow-lg outline-none data-[state=open]:animate-in data-[state=open]:fade-in-0", className)}
        {...props}
      >
        {children}
        <DialogPrimitive.Close className="absolute right-4 top-4 rounded-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <X className="h-4 w-4" />
          <span className="sr-only">Close</span>
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

export { Dialog, DialogContent, DialogTitle };
