import { tr } from "../i18n";
import { releaseDate, version } from "../../package.json";

export const APP_RELEASE = version;

export const APP_RELEASE_DATE = releaseDate;
const [year, month, day] = releaseDate.split("-");
export const APP_RELEASE_DATE_LABEL = tr("{0}年{1}月{2}日", year, month, day);
