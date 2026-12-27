const { defineConfig } = require('@vue/cli-service')

module.exports = defineConfig({
  transpileDependencies: true,
  devServer: {
    port: 8080,
    proxy: {
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true,
        // SSE + 停止生成: when the browser aborts the fetch, webpack-dev-server
        // must close the upstream request too, otherwise the API keeps generating,
        // saves the answer and charges for it behind the user's back.
        onProxyReq(proxyReq, req, res) {
          res.on('close', () => {
            if (!res.writableEnded) proxyReq.destroy()
          })
        }
      }
    }
  }
})
