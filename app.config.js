module.exports = ({ config }) => {
  if (process.env.TRAILRELAY_LOCAL_ANDROID !== '1') return config;
  return { ...config, plugins: [...(config.plugins ?? []), './plugins/with-local-android-network.cjs'] };
};
