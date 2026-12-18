FROM node:24-alpine
WORKDIR /app
COPY package.json ./
COPY src/core.js ./src/core.js
COPY src/guidance.js ./src/guidance.js
COPY src/dialogue.js ./src/dialogue.js
COPY src/activity-intent.js ./src/activity-intent.js
COPY src/goals.js ./src/goals.js
COPY src/memory.js ./src/memory.js
COPY src/organizer.js ./src/organizer.js
COPY gateway/server.js ./gateway/server.js
COPY gateway/support-guide.js ./gateway/support-guide.js
COPY gateway/soulchat.js ./gateway/soulchat.js
ENV HOST=0.0.0.0 PORT=8787
USER node
EXPOSE 8787
CMD ["node", "gateway/server.js"]
