module.exports = {
  apps: [{
    name: 'avaroom',
    script: 'src/app.js',
    instances: 1,
    autorestart: true,
    env: {
      NODE_ENV: 'production',
      PORT: 3000
    }
  }]
};
