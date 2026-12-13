/**
 * DownloadLib background module
 * Builds declarativeNetRequest session rules that add CORS headers
 * (Access-Control-Allow-Origin) to image CDN responses requested from service tabs
 * @module background/ImageCorsRules
 * @license MIT
 * @author arabikCC
 * @version 1.1.2
 */

import { extensionApi } from '../core/BrowserApi.js';
import { createLogger } from '../core/ConsoleLogger.js';
import { imageServerDomains, serviceConfigs } from '../services/ServiceHosts.js';
import { syncPluginHosts } from './PluginHosts.js';

const log = createLogger('ImageCorsRules');

/** Первый id сессионных правил CORS для CDN изображений. */
const CORS_RULE_ID_BASE = 2000;

/** Сколько id зарезервировано под правила CORS для CDN изображений. */
const CORS_RULE_ID_RANGE = 1000;

/**
 * Строит одно правило declarativeNetRequest, добавляющее Access-Control-Allow-Origin: *
 * к ответам CDN изображений, запрошенным через fetch/XHR со страниц сервиса.
 * @param {number} id - id правила.
 * @param {string[]} requestDomains - Домены CDN изображений.
 * @param {string[]} initiatorDomains - Домены страниц сервиса.
 * @returns {object} Правило declarativeNetRequest.
 */
function createCorsRule(id, requestDomains, initiatorDomains) {
    return {
        id,
        priority: 1,
        action: {
            type: 'modifyHeaders',
            responseHeaders: [
                { header: 'Access-Control-Allow-Origin', operation: 'set', value: '*' }
            ]
        },
        condition: {
            requestDomains,
            initiatorDomains,
            resourceTypes: ['xmlhttprequest', 'other']
        }
    };
}

/**
 * Строит сессионные правила CORS для всех встроенных сервисов и включённых
 * сервисных плагинов. Для каждого сервиса правило действует только на запросы
 * со страниц его хостов (`initiatorDomains`) к его доменам CDN (`requestDomains`).
 * @param {object[]} [configs] - Конфиги встроенных сервисов.
 * @param {object[]} [plugins] - Включённые пользовательские плагины.
 * @returns {object[]} Правила declarativeNetRequest.
 */
export function buildImageCorsRules(configs = serviceConfigs, plugins = []) {
    const rules = [];

    for (const config of configs) {
        const initiators = config.hosts || [];
        const domains = imageServerDomains(config);
        if (!initiators.length || !domains.length) continue;
        rules.push(createCorsRule(CORS_RULE_ID_BASE + rules.length, domains, [...initiators]));
    }

    for (const plugin of plugins) {
        if (!plugin?.service || plugin.enabled === false) continue;
        const initiators = plugin.hosts || [];
        const domains = imageServerDomains(plugin.serviceConfig);
        if (!initiators.length || !domains.length) continue;
        rules.push(createCorsRule(CORS_RULE_ID_BASE + rules.length, domains, [...initiators]));
    }

    return rules;
}

/**
 * Проверяет, относится ли id сессионного правила к правилам CORS для изображений.
 * @param {number} id - id правила.
 * @returns {boolean} true, если id лежит в диапазоне правил CORS.
 */
function isCorsRuleId(id) {
    return id >= CORS_RULE_ID_BASE && id < CORS_RULE_ID_BASE + CORS_RULE_ID_RANGE;
}

/**
 * Читает включённые плагины через syncPluginHosts, возвращая пустой список при ошибке.
 * @returns {Promise<object[]>} Включённые плагины с хостами.
 */
async function readPluginsSafe() {
    try {
        return await syncPluginHosts();
    } catch (e) {
        log.debug('Failed to read custom plugins for image CORS rules:', e);
        return [];
    }
}

/**
 * Заменяет сессионные правила CORS актуальными правилами для встроенных сервисов
 * и включённых сервисных плагинов: удаляет прежние правила диапазона 2000..2999
 * и добавляет новые одним вызовом updateSessionRules. Если список плагинов не
 * передан, читает его из storage.local через syncPluginHosts.
 * @param {?object[]} [plugins=null] - Включённые пользовательские плагины.
 * @returns {Promise<void>}
 */
export async function installImageCorsRules(plugins = null) {
    const dnr = extensionApi?.declarativeNetRequest;
    if (!dnr?.updateSessionRules) {
        log.warn('declarativeNetRequest session rules are not available');
        return;
    }

    try {
        const resolvedPlugins = plugins ?? await readPluginsSafe();
        const existing = await dnr.getSessionRules();
        const removeRuleIds = existing.map(rule => rule.id).filter(isCorsRuleId);
        const addRules = buildImageCorsRules(serviceConfigs, resolvedPlugins);
        await dnr.updateSessionRules({ removeRuleIds, addRules });
        log.info(`Installed ${addRules.length} image CORS rule(s)`);
    } catch (e) {
        log.warn('Failed to install image CORS rules:', e.message);
    }
}
