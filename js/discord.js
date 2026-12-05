// js/discord.js

const DISCORD_CLIENT_ID = '1562086307180576388'; // Твой ID приложения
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
        const { code } = await discordSdk.commands.authorize({
            client_id: DISCORD_CLIENT_ID,
            response_type: 'code',
            state: '',
            prompt: 'none',
            scope: ['identify', 'rpc.activities.write'], // rpc.activities.write — право менять статус
        });

        // ВАЖНО: Здесь мы отправляем код на твой бэкенд (Edge Function в Supabase)
        // Чтобы он обменял код на токен. Пока мы просто имитируем этот запрос.
        
        // ПРИМЕЧАНИЕ: Тебе нужно будет создать этот эндпоинт в Supabase
        const response = await fetch('https://pzcxolhvwopllmeaxvtb.supabase.co/functions/v1/discord-token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ code })
        });
        
        const { access_token } = await response.json();

        // Авторизуемся в SDK с полученным токеном
        await discordSdk.commands.authenticate({ access_token });
        console.log('✅ Авторизация в Discord прошла успешно!');
    } catch (error) {
        console.error('Ошибка авторизации Discord:', error);
    }
}

// 3. Обновление статуса (что будет показываться в профиле)
async function updateDiscordActivity(track) {
    if (!discordSdk) return; // Если мы не в Discord, ничего не делаем

    try {
        await discordSdk.commands.setActivity({
            activity: {
                type: 2, // 2 = "Listening" (Слушает)
                details: 'Слушает Fartify', // Верхняя строка
                state: `${track.title} — ${track.artist}`, // Нижняя строка
                assets: {
                    large_image: track.coverUrl || 'https://fartify.vip/photo/placeholder.jpg', // Обложка
                    large_text: track.album || 'Fartify',
                },
                timestamps: {
                    start: Date.now(), // Таймер начнёт идти с этого момента
                },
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