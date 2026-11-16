"""Tiny depthwise-separable CNN wake-word classifier (~60-120K params).

Input  : log-mel [B, 1, n_mels, T]
Output : [B, 1] logit → sigmoid = P(wake). Small enough to run per-frame in the browser.
"""
import torch
import torch.nn as nn


class DSConv(nn.Module):
    def __init__(self, cin, cout, stride=1):
        super().__init__()
        self.dw = nn.Conv2d(cin, cin, 3, stride=stride, padding=1, groups=cin, bias=False)
        self.pw = nn.Conv2d(cin, cout, 1, bias=False)
        self.bn = nn.BatchNorm2d(cout)
        self.act = nn.ReLU(inplace=True)

    def forward(self, x):
        return self.act(self.bn(self.pw(self.dw(x))))


class WakeCNN(nn.Module):
    def __init__(self, n_mels=32, width=32):
        super().__init__()
        self.stem = nn.Sequential(
            nn.Conv2d(1, width, 3, stride=1, padding=1, bias=False),
            nn.BatchNorm2d(width), nn.ReLU(inplace=True),
        )
        self.body = nn.Sequential(
            DSConv(width, width, stride=2),
            DSConv(width, width * 2, stride=2),
            DSConv(width * 2, width * 2, stride=2),
            DSConv(width * 2, width * 2, stride=1),
        )
        self.head = nn.Linear(width * 2, 1)

    def forward(self, x):
        x = self.stem(x)
        x = self.body(x)
        x = x.mean(dim=(2, 3))     # global average pool
        return self.head(x)        # logit [B,1]
