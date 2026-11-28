import type { RoleId } from "@/lib/roles";
import type { FollowKind } from "@/lib/workspace";

type DemoPost = { id: string; authorSlug: string; authorRole: RoleId; hoursAgo: number; text: string };

/** Демо-лента. Время — от момента сброса, чтобы лента всегда выглядела свежей. */
export const DEMO_POSTS: DemoPost[] = [
  {
    id: "post-demo-kevorkova-1",
    authorSlug: "kevorkova",
    authorRole: "casting",
    hoursAgo: 2,
    text: "«Тихий январь»: продлеваем приём самопроб на главную женскую роль, 28–34. Важны живая пауза и тишина в кадре — без «театра». Сцены в карточке кастинга.",
  },
  {
    id: "post-demo-soykina-1",
    authorSlug: "soykina",
    authorRole: "agent",
    hoursAgo: 5,
    text: "В ростере «Актёр 1» обновили портфолио: свежие пробы Аглаи Шиловской и Александра Метелкина. Кастинг-директорам — ссылки по запросу в личке.",
  },
  {
    id: "post-demo-vzmetnev-1",
    authorSlug: "vzmetnev",
    authorRole: "actor",
    hoursAgo: 9,
    text: "Отправил самопробу на «Тихий январь». С июля свободен для полного метра и сериалов, Москва и выезд.",
  },
  {
    id: "post-demo-lerman-1",
    authorSlug: "lerman-olga",
    authorRole: "actor",
    hoursAgo: 14,
    text: "Закончили смену в павильоне: сериал выходит осенью на Кинопоиске. Спасибо группе — двенадцать часов на одном дыхании.",
  },
  {
    id: "post-demo-gneusheva-1",
    authorSlug: "gneusheva",
    authorRole: "agent",
    hoursAgo: 20,
    text: "Ищем площадку для читки на 15 человек в центре Москвы на следующей неделе. Подскажите проверенные залы.",
  },
  {
    id: "post-demo-ustyugov-1",
    authorSlug: "ustyugov-aleksandr",
    authorRole: "actor",
    hoursAgo: 28,
    text: "Июнь занят съёмками в Петербурге, с июля открыт для проб. Агент на связи.",
  },
  {
    id: "post-demo-kevorkova-2",
    authorSlug: "kevorkova",
    authorRole: "casting",
    hoursAgo: 34,
    text: "Совет к самопробам: первые десять секунд — без представления, сразу в сцену. Имя и контакты мы и так видим в карточке.",
  },
  {
    id: "post-demo-shilovskaya-1",
    authorSlug: "shilovskaya-aglaya",
    authorRole: "actor",
    hoursAgo: 46,
    text: "Новые портретные фото в профиле — снимали на плёнку. Буду рада обратной связи от коллег.",
  },
  {
    id: "post-demo-pegova-1",
    authorSlug: "pegova-irina",
    authorRole: "actor",
    hoursAgo: 60,
    text: "Вернулась с фестиваля: три дня показов и разговоров о новом русском кино. Вдохновения хватит до конца сезона.",
  },
  {
    id: "post-demo-metelkin-1",
    authorSlug: "metelkin-aleksandr",
    authorRole: "actor",
    hoursAgo: 75,
    text: "Записал новую визитку на две минуты: драма и комедия. Ссылка в профиле.",
  },
];

/** Кто на кого подписан в демо (по ролям персон). Агентство подписки — его агенты и ростер. */
export const DEMO_FOLLOWS: { follower: RoleId; kind: FollowKind; id: string }[] = [
  { follower: "actor", kind: "person", id: "kevorkova" },
  { follower: "actor", kind: "person", id: "soykina" },
  { follower: "casting", kind: "agency", id: "akter1" },
  { follower: "casting", kind: "person", id: "gneusheva" },
  { follower: "agent", kind: "person", id: "kevorkova" },
];
