<div align="center">
  <img src="./screenshots/preview.png" alt="DownloadLib Banner" width="100%"/>
</div>

<div align="center">

# DownloadLib

**Браузерное расширение для загрузки манги и ранобэ с MangaLib и RanobeLib**

[![Tests](https://github.com/ivanvit100/DownloadLib/actions/workflows/test.yaml/badge.svg)](https://github.com/ivanvit/DownloadLib/actions/workflows/test.yaml)
![Code Coverage](https://img.shields.io/badge/Coverage-100%25-brightgreen)
[![API Check](https://github.com/ivanvit100/DownloadLib/actions/workflows/health-check.yaml/badge.svg)](https://github.com/ivanvit100/DownloadLib/actions/workflows/health-check.yaml)

![Version](https://img.shields.io/badge/version-1.1.1-blue)

[📦 Скачать](#установка) · [⚠️ Сообщить об ошибке](https://github.com/ivanvit100/DownloadLib/issues) · [✏️ Участвовать в разработке](CONTRIBUTING.md)

</div>

<div align="center">

> Хотите помочь проекту или узнать, что планируется в следующих версиях? Смотрите [CONTRIBUTING.md](CONTRIBUTING.md).

</div>

---

## О проекте

**DownloadLib** — расширение для браузера, позволяющее скачивать мангу с порталов [*MangaLib*](https://mangalib.me/) и [*RanobeLib*](https://ranobelib.me/) в форматах *FB2*, *EPUB*, *MOBI*, *PDF*, *CBZ* и *TXT/JPEG*. Поддерживает автоматическую обработку изображений и текста, гибкие настройки скорости загрузки и размеров загружаемых файлов.

---

## Скриншоты

<div align="center">
  <table>
    <tr>
      <td align="center">
        <img src="./screenshots/MangaLib_example.png" alt="MangaLib" width="300"/>
        <br/>
        <sub><b>MangaLib</b></sub>
      </td>
      <td align="center">
        <img src="./screenshots/RanobeLib_example.png" alt="RanobeLib" width="300"/>
        <br/>
        <sub><b>RanobeLib</b></sub>
      </td>
      <td align="center">
        <img src="./screenshots/plugin_example.png" alt="plugin" width="300"/>
        <br/>
        <sub><b>Плагин</b></sub>
      </td>
    </tr>
    <tr>
      <td align="center">
        <img src="./screenshots/history_example.png" alt="MangaLib" width="300"/>
        <br/>
        <sub><b>История</b></sub>
      </td>
      <td align="center">
        <img src="./screenshots/settings_example.png" alt="MangaLib" width="300"/>
        <br/>
        <sub><b>Настройки</b></sub>
      </td>
      <td align="center">
        <img src="./screenshots/button_example.png" alt="Кнопка на сайте" width="300"/>
        <br/>
        <sub><b>Кнопка на сайте</b></sub>
      </td>
    </tr>
  </table>
</div>

---

## Возможности

<table>
  <tr>
    <td>⬇️ <b>Форматы загрузки</b></td>
    <td>FB2, EPUB, MOBI, PDF, CBZ, TXT, JPEG (ZIP)</td>
  </tr>
  <tr>
    <td>📋 <b>Выборочная загрузка</b></td>
    <td>Загрузка определённых глав и томов произведения</td>
  </tr>
  <tr>
    <td>⏸️ <b>Гибкая настройка</b></td>
    <td>Лимит запросов в минуту и ограничение частей файла по размеру или числу глав</td>
  </tr>
  <tr>
    <td>🖼️ <b>Автокадрирование</b></td>
    <td>Разбиение длинных страниц манги на части для читалок</td>
  </tr>
  <tr>
    <td>⚙️ <b>Выбор перевода</b></td>
    <td>Возможность выбрать понравившегося переводчика при имеющихся альтернативных переводах</td>
  </tr>
  <tr>
    <td>🔗 <b>Система плагинов</b></td>
    <td>Возможность расширять список поддерживаемых сайтов и форматов</td>
  </tr>
  <tr>
    <td>🖱️ <b>Кнопка на сайте</b></td>
    <td>Встроенная кнопка быстрого скачивания прямо на странице тайтла</td>
  </tr>
  <tr>
    <td>🛡️ <b>Блокировка рекламы</b></td>
    <td>Автоматически скрывает рекламу на страницах тайтлов</td>
  </tr>
</table>

---

## Поддерживаемые браузеры

| Браузер | Минимальная версия | Поддержка |
|---|---|---|
| **Firefox** | 115 | Полная поддержка всех функций |
| **Chromium** (Chrome, Edge, Яндекс и др.) | 102 | Полная поддержка всех функций |
| **Firefox для Android** | 115 | ⚠️ Бета — некоторые функции могут работать нестабильно |

Минимальные версии определяются API расширений, на которые опирается DownloadLib, прежде всего `storage.session`. Для Chromium-браузеров указана версия движка Chromium: у Яндекс Браузера и некоторых других браузеров своя нумерация версий.

---

## Установка

### Готовые сборки

1. Откройте раздел [**Releases**](https://github.com/ivanvit100/DownloadLib/releases).
2. Для **Firefox** скачайте `.xpi` файл последней версии.
3. Для **Chromium-браузеров** (Chrome, Edge, Яндекс и др.) скачайте `.crx` файл.

### Ручная установка

<details>
<summary><b>Firefox</b></summary>

1. Клонируйте репозиторий:
   ```sh
   git clone https://github.com/ivanvit100/DownloadLib
   ```
2. Откройте страницу `about:debugging` в Firefox (версия 115 или новее).
3. Во вкладке **«Этот Firefox»** выберите **«Загрузить временное дополнение»**.
4. Убедитесь, что выбран файл [`manifest.firefox.json`](manifest.firefox.json) (переименуйте в `manifest.json`).

</details>

<details>
<summary><b>Chromium-браузеры</b></summary>

1. Клонируйте репозиторий:
   ```sh
   git clone https://github.com/ivanvit100/DownloadLib
   ```
2. Откройте страницу `chrome://extensions/` в браузере (Chromium 102 или новее).
3. Включите **«Режим разработчика»**.
4. Нажмите **«Загрузить распакованное расширение»** и выберите папку проекта.
5. Убедитесь, что выбран файл [`manifest.chrome.json`](manifest.chrome.json) (переименуйте в `manifest.json`).

</details>

---

## Использование

1. Откройте страницу манги на **MangaLib** или **RanobeLib**.
2. Кликните по иконке расширения или нажмите встроенную кнопку на сайте.
3. Выберите нужный формат — FB2, EPUB, MOBI, PDF, CBZ или TXT/JPEG.
4. При необходимости задайте диапазон глав (по главам или по томам) и перевод. Лимит запросов в минуту и ограничение части файла (по размеру или по числу глав) настраиваются в настройках расширения.
5. Нажмите **«Скачать книгу»**.

---

## Сообщить об ошибке

Если что-то не работает, приложите к отчёту отладочную информацию: по ней проще найти причину. Расширение собирает её само, начиная с версии 1.1.1.

1. Откройте попап расширения и нажмите на шестерёнку в левом верхнем углу.
2. Прокрутите окно настроек вниз до раздела **«Отладочная информация»** и нажмите **«Скопировать»**. В буфер обмена попадут версия расширения, браузер, ОС и последние 20 предупреждений и ошибок.
3. Создайте [Bug Report](https://github.com/ivanvit100/DownloadLib/issues/new?template=bug-report.yaml) и вставьте текст в поле «Отладочная информация».

> Токены авторизации в журнале скрываются автоматически, но в нём могут остаться адреса тайтлов. Проверьте текст перед отправкой.

---

## Технические детали

- Для PDF используется **html2pdf**, для EPUB, CBZ и JPEG — **JSZip**.
- Код — нативные ES-модули без сборки; все запросы к сервису идут из его открытой вкладки.
- Ядро загрузки, сетевой слой, история и авторизация — в [`core/`](core/).
- Форматтеры — в [`exporters/`](exporters/).
- Адаптеры сайтов — в [`services/`](services/).
- UI popup и шаблоны видов — в [`ui/`](ui/) и [`templates/`](templates/).
- Контент-скрипты (очистка рекламы на странице, кнопка на сайте) — в [`content/`](content/).
- Фоновые скрипты (общий для всех окон ограничитель запросов, хранилище токенов, перехват запросов, маршрутизация сообщений, блокировка рекламных запросов) — в [`background/`](background/).
- Подробности — в [ARCHITECTURE.md](ARCHITECTURE.md), включая контракт плагинов.
- Для Chrome/Chromium используется [`manifest.chrome.json`](manifest.chrome.json) и Service Worker.
- Для Firefox — [`manifest.firefox.json`](manifest.firefox.json) и фоновая страница.
- Покрытие тестами 100% через **Vitest**.

---

## Благодарности

Отдельное спасибо контрибьюторам проекта:

<div align="center">
  <table>
    <tr>
      <td align="center">
        <a href="https://github.com/BlackRavenoo">
          <img src="https://github.com/BlackRavenoo.png" width="48" style="border-radius:50%"/>
          <br/><sub><b>BlackRavenoo</b></sub>
        </a>
      </td>
      <td align="center">
        <a href="https://github.com/Dordovel">
          <img src="https://github.com/Dordovel.png" width="48" style="border-radius:50%"/>
          <br/><sub><b>Dordovel</b></sub>
        </a>
      </td>
      <td align="center">
        <a href="https://github.com/arabikCC">
          <img src="https://github.com/arabikCC.png" width="48" style="border-radius:50%"/>
          <br/><sub><b>arabikCC</b></sub>
        </a>
      </td>
      <td align="center">
        <a href="https://github.com/weltora">
          <img src="https://github.com/weltora.png" width="48" style="border-radius:50%"/>
          <br/><sub><b>weltora</b></sub>
        </a>
      </td>
    </tr>
  </table>
</div>

---

## Другие проекты

- [`SoundDLib`](https://github.com/ivanvit100/SoundDLib) - загрузка музыки с различных сервисов

---

## Обратная связь

- [GitHub Issues](https://github.com/ivanvit100/DownloadLib/issues)
- Автор: [ivanvit.ru](https://ivanvit.ru)

---

<div align="center">
  <sub>DownloadLib — ваш удобный способ сохранить любимую мангу!</sub>
</div>
