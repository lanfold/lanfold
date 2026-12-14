import { PageHeader } from "@/components/page.tsx";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty.tsx";
import { useI18n } from "@/i18n/index.tsx";
import type { NavItem } from "@/nav.ts";
import { Construction } from "lucide-react";

export function NotBuiltPage({ item }: { item: NavItem }) {
  const { t } = useI18n();
  return (
    <>
      <PageHeader title={t(item.label)} />
      <Empty className="border border-dashed">
        <EmptyHeader>
          <EmptyMedia variant="icon">
            <Construction />
          </EmptyMedia>
          <EmptyTitle>{t("state.not_built_title")}</EmptyTitle>
          <EmptyDescription>{t("state.not_built_text", { milestone: item.milestone, page: item.design })}</EmptyDescription>
        </EmptyHeader>
      </Empty>
    </>
  );
}
