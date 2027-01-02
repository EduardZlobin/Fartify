// js/discord.js

const DISCORD_CLIENT_ID = '1562086307180576838'; // Твой ID приложения
let discordSdk = null;

// 1. Инициализация Discord SDK
async function initDiscordSDK() {
    // Проверяем, запущен ли сайт ВНУТРИ Discord
    if (window.location.ancestorOrigins && window.location.ancestorOrigins[0]?.includes('discordsays.com')) {
        try {
            discordSdk = new DiscordSDK(DISCORD_CLIENT_ID);
            await discordSdk.ready();
            console.log('✅ Discord SDK готов!');
            
            // Запускаем авторизацию
            await authorizeDiscord();
        } catch (e) {
            console.error('Ошибка Discord SDK:', e);
        }
    }
}

// 2. Авторизация
async function authorizeDiscord() {
    if (!discordSdk) return;
    
    try {
        console.log('Запрашиваем авторизацию в Discord...');
        // SDK САМ обработает эту команду и покажет окно запроса прав
        const { code } = await discordSdk.commands.authorize({
            client_id: DISCORD_CLIENT_ID, // Здесь должен быть 6388 или 6838 (как в твоем портале)
            response_type: 'code',
            state: '',
            prompt: 'consent', // 'consent' заставит показать окно, если первый раз
            scope: ['identify', 'rpc.activities.write'], 
        });

        console.log('Получен код авторизации, отправляем в Supabase...');
        
        // Отправляем этот код на твой сервер Supabase
        const response = await fetch('https://pzcxolhvwopllmeaxvtb.supabase.co/functions/v1/discord-token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ code })
        });
        
        const data = await response.json();
        
        if (data.error) {
            throw new Error(data.error);
        }

        console.log('Токен получен! Авторизовываемся...');
        await discordSdk.commands.authenticate({ access_token: data.access_token });
        
        console.log('✅ Успешная авторизация! Можно обновлять статус.');
        
    } catch (error) {
        console.error('❌ Ошибка авторизации Discord:', error);
    }
}

// 3. Обновление статуса, когда сайт открыт внутри Discord. state собирает js/discord-status.js
async function updateDiscordActivity(state) {
    if (!discordSdk || !state.playing) return;
    const start = Date.now() - Math.round(state.time * 1000);
    const pad = text => text.length < 2 ? text + '\u2800' : text; // короче двух знаков Discord не берёт
    try {
        await discordSdk.commands.setActivity({
            activity: {
                type: 2, // «Слушает»
                details: pad(state.title),
                state: pad(state.artist),
                assets: { large_image: state.cover || 'https://fartify.vip/photo/placeholder.jpg', large_text: pad(state.album || 'Fartify') },
                timestamps: { start, ...(state.duration && { end: start + Math.round(state.duration * 1000) }) },
            },
        });
    } catch (error) {
        console.error('Ошибка обновления статуса Discord:', error);
    }
}

// Запускаем инициализацию при загрузке страницы
document.addEventListener('DOMContentLoaded', () => {
    initDiscordSDK();
});