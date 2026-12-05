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