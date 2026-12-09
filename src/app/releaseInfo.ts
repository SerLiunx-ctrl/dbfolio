import { releaseDate, version } from "../../package.json";

export const APP_RELEASE = version;

export const APP_RELEASE_DATE = releaseDate;
const [year, month, day] = releaseDate.split("-");
export const APP_RELEASE_DATE_LABEL = `${year}年${month}月${day}日`;
