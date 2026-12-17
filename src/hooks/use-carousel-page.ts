import { useEffect, useState, type RefObject } from "react";
import type { CarouselApi } from "@/components/ui/carousel";

/** The carousel's current page. Focus inside a page that slides away moves to the carousel itself. */
export function useCarouselPage(carousel: RefObject<HTMLDivElement>, startIndex = 0) {
  const [api, setApi] = useState<CarouselApi>();
  const [page, setPage] = useState(startIndex);
  useEffect(() => {
    if (!api) return;
    const updatePage = () => {
      if (carousel.current?.contains(document.activeElement)) carousel.current.focus({ preventScroll: true });
      setPage(api.selectedScrollSnap());
    };
    updatePage();
    api.on("select", updatePage).on("reInit", updatePage);
    return () => { api.off("select", updatePage).off("reInit", updatePage); };
  }, [api, carousel]);
  return { page, setApi };
}
